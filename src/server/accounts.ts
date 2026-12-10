// Application accounts (G2): a users file the administrator manages with `basecraft-web user ...`. Passwords are stored as scrypt hashes, never in clear.
// A user with no hash cannot sign in with a password: it only gives roles to a database login (database accounts mode).
import crypto from 'node:crypto';
import fs from 'node:fs';
import { foldName } from '../shared/field-types';
import { replaceFile } from '../main/replace-file';

export interface UserRecord { name: string; hash?: string; roles: string[]; disabled?: boolean }
export const MIN_PASSWORD = 10;
const N = 131072, R = 8, P = 1, KEYLEN = 32; // 2^17: about 0.3 s a check, 134 MB while it runs (OWASP's scrypt guidance)
const scrypt = (pw: string, salt: Buffer, n: number, r: number, p: number, len: number) => new Promise<Buffer>((resolve, reject) => {
  crypto.scrypt(pw.normalize('NFKC'), salt, len, { N: n, r, p, maxmem: 128 * n * r * 2 }, (e, k) => (e ? reject(e) : resolve(k)));
});

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${(await scrypt(pw, salt, N, R, P, KEYLEN)).toString('base64')}`;
}
/** A hash made with weaker parameters than today's: rehashed at the next good sign-in. */
export const needsRehash = (stored: string | undefined): boolean => Number(stored?.split('$')[1]) < N;
export async function checkPassword(pw: string, stored: string | undefined): Promise<boolean> {
  const f = (stored ?? DUMMY).split('$');
  if (f.length !== 6 || f[0] !== 'scrypt') return false;
  const [n, r, p] = [Number(f[1]), Number(f[2]), Number(f[3])];
  if (![n, r, p].every((x) => Number.isInteger(x) && x > 0) || n > 1 << 20) return false;
  const want = Buffer.from(f[5]!, 'base64');
  let got: Buffer;
  try { got = await scrypt(pw, Buffer.from(f[4]!, 'base64'), n, r, p, want.length); } catch { return false; } // parameters scrypt refuses
  return stored !== undefined && got.length === want.length && crypto.timingSafeEqual(got, want);
}
/** Checked for an unknown user too: the answer takes as long, so the time does not tell which names exist. */
const DUMMY = `scrypt$${N}$${R}$${P}$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(KEYLEN).toString('base64')}`;

/** The one key of an account name everywhere (users file, locks, limits): NFKC, trimmed, folded as BaseCraft folds object names. */
export const accountKey = (n: string): string => foldName(n.normalize('NFKC').trim());
const key = accountKey;
const okName = (n: string) => n.length >= 1 && n.length <= 128 && !/[\u0000-\u001f]/.test(n);

export class Accounts {
  private cache: { mtime: number; users: UserRecord[] } | null = null;
  private warned = false;
  constructor(readonly file: string) {}

  /** Re-read when the file changed (the administrator edits it while the server runs). A file that does not read signs nobody in. */
  private users(): UserRecord[] {
    let mtime = -1;
    try { const st = fs.statSync(this.file); mtime = st.mtimeMs; if (!this.warned && process.platform !== 'win32' && st.mode & 0o077) { this.warned = true; console.error(`users file ${this.file} is readable by other users (mode ${(st.mode & 0o777).toString(8)}): chmod 600`); } } catch { return []; }
    if (this.cache?.mtime === mtime) return this.cache.users;
    let users: UserRecord[] = [];
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { version?: unknown; users?: unknown };
      if (j.version !== 1 || !Array.isArray(j.users)) throw new Error('shape');
      users = j.users.map((u: Partial<UserRecord>) => {
        if (typeof u?.name !== 'string' || !okName(u.name) || !Array.isArray(u.roles) || !u.roles.every((r) => typeof r === 'string')) throw new Error('user');
        return { name: u.name, roles: u.roles as string[], ...(typeof u.hash === 'string' ? { hash: u.hash } : {}), ...(u.disabled === true ? { disabled: true } : {}) };
      });
    } catch (e) { console.error(`users file ${this.file}: ${(e as Error).message}: nobody can sign in with it`); users = []; }
    this.cache = { mtime, users };
    return users;
  }
  list(): UserRecord[] { return this.users().map(({ hash, ...u }) => ({ ...u, ...(hash ? { hash: '(set)' } : {}) })); }
  find(name: string): UserRecord | undefined { return this.users().find((u) => key(u.name) === key(name)); }
  /** The roles of a database login: the entry whose name is EXACTLY the login (PostgreSQL role names are case-sensitive: `Bob` is not `bob`, so it does not take bob's roles). */
  rolesOfLogin(login: string): string[] { const u = this.users().find((x) => x.name === login.trim()); return u && !u.disabled ? u.roles : []; }
  rolesOf(name: string): string[] { return this.find(name)?.disabled ? [] : this.find(name)?.roles ?? []; }
  /** The record when the name and password match an enabled account, else null (same work either way). */
  async verify(name: string, password: string): Promise<UserRecord | null> {
    const u = this.find(name);
    const ok = await checkPassword(password, u?.hash);
    if (!(ok && u && !u.disabled)) return null;
    if (needsRehash(u.hash)) { try { await this.setPassword(u.name, password); } catch { /* a busy or read-only file: next time */ } }
    return u;
  }

  /** One writer at a time (the server rehashing while the administrator edits): a lock file, a stale one (30 s) is broken. */
  private locked<T>(fn: () => T): T {
    const lock = `${this.file}.lock`;
    for (let i = 0; ; i++) {
      try { fs.closeSync(fs.openSync(lock, 'wx', 0o600)); break; } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || i > 100) throw e;
        try { if (Date.now() - fs.statSync(lock).mtimeMs > 30_000) fs.rmSync(lock, { force: true }); } catch { /* gone */ }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
    }
    try { this.cache = null; return fn(); } finally { fs.rmSync(lock, { force: true }); }
  }
  private write(users: UserRecord[]): void {
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, users }, null, 2), { mode: 0o600 });
    replaceFile(tmp, this.file);
    this.cache = null;
  }
  /** For a change: the file as it is, or none yet; one that does not read is never overwritten. */
  private all(): UserRecord[] {
    if (!fs.existsSync(this.file)) return [];
    try { JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { throw new Error(`${this.file} does not read: fix or remove it first`); }
    return this.users();
  }
  async add(name: string, password: string | null, roles: string[]): Promise<void> {
    if (!okName(name)) throw new Error('the name is 1 to 128 characters, no control character');
    if (password !== null && password.length < MIN_PASSWORD) throw new Error(`the password has at least ${MIN_PASSWORD} characters`);
    const users = this.all();
    if (users.some((u) => key(u.name) === key(name))) throw new Error(`${name} already exists`);
    const hash = password !== null ? await hashPassword(password) : undefined;
    this.locked(() => {
      const now = this.all();
      if (now.some((u) => key(u.name) === key(name))) throw new Error(`${name} already exists`);
      this.write([...now, { name, roles, ...(hash ? { hash } : {}) }]);
    });
  }
  async setPassword(name: string, password: string): Promise<void> {
    if (password.length < MIN_PASSWORD) throw new Error(`the password has at least ${MIN_PASSWORD} characters`);
    const hash = await hashPassword(password);
    this.change(name, (u) => ({ ...u, hash }));
  }
  setRoles(name: string, roles: string[]): void { this.change(name, (u) => ({ ...u, roles })); }
  setDisabled(name: string, disabled: boolean): void { this.change(name, ({ disabled: _d, ...u }) => (disabled ? { ...u, disabled: true } : u)); }
  remove(name: string): void { this.locked(() => { const u = this.all(); if (!u.some((x) => key(x.name) === key(name))) throw new Error(`${name} does not exist`); this.write(u.filter((x) => key(x.name) !== key(name))); }); }
  private change(name: string, fn: (u: UserRecord) => UserRecord): void {
    this.locked(() => {
      const users = this.all();
      if (!users.some((u) => key(u.name) === key(name))) throw new Error(`${name} does not exist`);
      this.write(users.map((u) => (key(u.name) === key(name) ? fn(u) : u)));
    });
  }
}
