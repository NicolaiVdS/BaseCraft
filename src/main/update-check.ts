// A notice when a newer BaseCraft is out (batch 30). Off until the user says yes. When on: at most one request a day to the public
// list of the repository's releases, from the main process. What comes back is untrusted: it is read as JSON of bounded size and
// time, only tag names that are versions count, and the page that « What's new » opens is built here from the repository's own
// address and the checked tag. Nothing is downloaded or installed.
import { readFileSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import type { UpdateNotice, UpdateState } from '../shared/api';
import { replaceFile } from './replace-file';

export const REPO = 'gdsolutions-dev/BaseCraft';
export const RELEASES_URL = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
const PAGE = `https://github.com/${REPO}/releases/tag/`;
/** A release whose notes hold this HTML comment is about data loss or security: its notice cannot be skipped for good. */
export const IMPORTANT_MARKER = '<!-- basecraft:important -->';
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_ASKS = 3;
export const LIMITS = { timeoutMs: 10_000, maxBytes: 1_000_000, redirects: 3 } as const;

const TAG = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;
const parts = (v: string): number[] | null => { const m = TAG.exec(v); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
/** <0, 0, >0 like a sort comparator; null when either is not a version (0.9.10 is above 0.9.9). */
export function compareVersions(a: string, b: string): number | null {
  const x = parts(a), y = parts(b);
  if (!x || !y) return null;
  return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
}

/** The releases newer than `current`, from a GitHub answer. Drafts and tags that are not versions are ignored; `important`: any of them
 *  carries the marker (a user who skipped one still hears of the one that matters). The notes themselves are never kept. */
export function newestRelease(json: unknown, current: string): UpdateNotice | null {
  if (!Array.isArray(json)) return null;
  let best: { tag: string; version: string } | null = null;
  let important = false;
  for (const r of json.slice(0, 100)) {
    if (r === null || typeof r !== 'object') continue;
    const { tag_name: tag, draft, body } = r as { tag_name?: unknown; draft?: unknown; body?: unknown };
    if (typeof tag !== 'string' || draft === true || !parts(tag)) continue;
    const version = tag.replace(/^v/, '');
    if ((compareVersions(version, current) ?? 0) <= 0) continue;
    if (typeof body === 'string' && body.length <= 200_000 && body.includes(IMPORTANT_MARKER)) important = true;
    if (!best || compareVersions(version, best.version)! > 0) best = { tag, version };
  }
  return best ? { version: best.version, important } : null;
}

/** The page « What's new » opens: this repository's release of the version. */
export const releasePage = (version: string): string => `${PAGE}v${version}`;

// ---- the request ---------------------------------------------------------------------------------------------------------------
/** The part of Electron's ClientRequest this file uses (net.request), so that a test can stand in for it. */
export interface RequestLike extends EventEmitter { setHeader(k: string, v: string): void; end(): void; abort(): void; followRedirect(): void }
export interface ResponseLike extends EventEmitter { statusCode: number; headers: Record<string, string | string[] | undefined> }

/** GET `url` as JSON: 10 s in all, 1 MB, status 200, a redirect only inside the origin asked (GitHub moves a renamed repository
 *  within api.github.com), three at most. Rejects on anything else; the caller decides whether to say so. */
export function getJson(open: (url: string) => RequestLike, url: string, limits: { timeoutMs: number; maxBytes: number; redirects: number } = LIMITS): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const origin = new URL(url).origin;
    const req = open(url);
    let done = false, followed = 0;
    const end = (err: Error | null, value?: unknown) => {
      if (done) return;
      done = true; clearTimeout(timer);
      if (err) { try { req.abort(); } catch { /* already over */ } reject(err); } else resolve(value);
    };
    const timer = setTimeout(() => end(new Error('timeout')), limits.timeoutMs);
    req.setHeader('Accept', 'application/vnd.github+json');
    req.setHeader('User-Agent', 'BaseCraft');
    req.setHeader('Accept-Language', 'en');   // Chromium adds the language of the system when none is set: a fixed one says nothing about the user
    req.on('redirect', (_status: number, _method: string, to: string) => {
      let ok = false;
      try { ok = new URL(to).origin === origin && ++followed <= limits.redirects; } catch { /* not an address */ }
      if (ok) req.followRedirect(); else end(new Error('redirect'));
    });
    req.on('error', (e: Error) => end(e));
    req.on('abort', () => end(new Error('aborted')));
    req.on('response', (res: ResponseLike) => {
      if (res.statusCode !== 200) return end(new Error(`status ${res.statusCode}`));
      const len = Number(res.headers['content-length']);
      if (Number.isFinite(len) && len > limits.maxBytes) return end(new Error('too large'));
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > limits.maxBytes) return end(new Error('too large'));
        chunks.push(c);
      });
      res.on('error', (e: Error) => end(e));
      res.on('end', () => { try { end(null, JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { end(new Error('not json')); } });
    });
    req.end();
  });
}

// ---- the state -----------------------------------------------------------------------------------------------------------------
interface Stored { choice: 'unset' | 'yes' | 'no'; asked: number; lastCheck: number | null; newer: UpdateNotice | null; skipped: string | null }
const FRESH: Stored = { choice: 'unset', asked: 0, lastCheck: null, newer: null, skipped: null };
const isVersion = (v: unknown): v is string => typeof v === 'string' && parts(v) !== null;

function readStored(file: string): Stored {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const n = j.newer as { version?: unknown; important?: unknown } | null;
    return {
      choice: j.choice === 'yes' || j.choice === 'no' ? j.choice : 'unset',
      asked: Number.isInteger(j.asked) ? Math.min(Math.max(j.asked as number, 0), MAX_ASKS) : 0,
      lastCheck: typeof j.lastCheck === 'number' && Number.isFinite(j.lastCheck) ? j.lastCheck : null,
      newer: n && isVersion(n.version) ? { version: n.version, important: n.important === true } : null,
      skipped: isVersion(j.skipped) ? j.skipped : null,
    };
  } catch { return { ...FRESH }; }
}

export interface UpdateDeps {
  file: string;
  /** The running version. */
  current: string;
  now(): number;
  /** The one function that reaches the network; called only when the user said yes. */
  fetchReleases(): Promise<unknown>;
  /** Nothing is asked or checked now: the administrator turned it off, a runtime base (.basecraftr) is open, or this run makes no request (tests). */
  off(): boolean;
  changed(s: UpdateState): void;
}

export class UpdateChecker {
  private s: Stored;
  private shown = false;      // the question was displayed in this run
  private busy = false;
  constructor(private readonly d: UpdateDeps) { this.s = readStored(d.file); }

  state(): UpdateState {
    const off = this.d.off();
    const n = this.s.newer;
    const newer = !off && this.s.choice === 'yes' && n && (compareVersions(n.version, this.d.current) ?? 0) > 0 && (n.important || n.version !== this.s.skipped) ? n : null;
    return {
      available: !off, choice: this.s.choice, lastCheck: this.s.lastCheck, newer,
      ask: !off && this.s.choice === 'unset' && (this.s.asked < MAX_ASKS || this.shown),
    };
  }

  /** The question was displayed (counted once per run), the user answered it, or closed it without an answer. */
  answer(a: 'shown' | 'yes' | 'no' | 'closed'): UpdateState {
    if (this.d.off()) return this.state();
    if (a === 'shown') { if (!this.shown && this.s.choice === 'unset') { this.shown = true; this.s.asked = Math.min(this.s.asked + 1, MAX_ASKS); this.save(); } }
    else if (a === 'yes' || a === 'no') { this.s.choice = a; if (a === 'no') this.s.newer = null; this.save(); }
    return this.emit();
  }

  /** « Skip this version »: refused for an important one. */
  skip(): UpdateState {
    const n = this.s.newer;
    if (n && !n.important) { this.s.skipped = n.version; this.save(); }
    return this.emit();
  }

  /** The page of the version in the notice (null: none); built here, never taken from the answer. */
  page(): string | null { return this.state().newer ? releasePage(this.state().newer!.version) : null; }

  /** Once a day at most; silent on any failure. Never a request unless the user said yes. */
  async maybeCheck(): Promise<void> {
    if (this.s.choice !== 'yes' || this.d.off()) return;
    if (this.s.lastCheck !== null && this.d.now() - this.s.lastCheck < DAY_MS && this.d.now() >= this.s.lastCheck) return;
    await this.run().catch(() => undefined);
  }

  /** « Check now »: the same request, and its failure is told (ok false). Only when the user said yes. */
  async checkNow(): Promise<{ ok: boolean; state: UpdateState }> {
    if (this.s.choice !== 'yes' || this.d.off()) return { ok: false, state: this.state() };
    try { await this.run(); return { ok: true, state: this.state() }; } catch { return { ok: false, state: this.state() }; }
  }

  private async run(): Promise<void> {
    if (this.busy) throw new Error('busy');
    this.busy = true;
    try {
      const found = newestRelease(await this.d.fetchReleases(), this.d.current);
      this.s.lastCheck = this.d.now();
      this.s.newer = found;
      this.save();
      this.emit();
    } finally { this.busy = false; }
  }

  private emit(): UpdateState { const s = this.state(); this.d.changed(s); return s; }

  private save(): void {
    try { const tmp = `${this.d.file}.tmp`; writeFileSync(tmp, JSON.stringify(this.s), 'utf8'); replaceFile(tmp, this.d.file); } catch (e) { console.error(e); }
  }
}

/** The address to ask. A packaged application ignores the environment; a development one may point at a fake server, and a test run
 *  (BASECRAFT_E2E) only at this computer. null: no request in this run. */
export function releasesUrl(env: NodeJS.ProcessEnv, packaged: boolean): string | null {
  const test = env.BASECRAFT_E2E === '1' && !packaged;
  const own = packaged ? undefined : env.BASECRAFT_UPDATE_URL;
  if (own) {
    try { const u = new URL(own); if (!test || u.hostname === '127.0.0.1' || u.hostname === 'localhost') return own; } catch { /* not an address */ }
    return null;
  }
  return test ? null : RELEASES_URL;
}
