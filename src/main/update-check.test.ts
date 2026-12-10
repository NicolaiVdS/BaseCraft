import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  DAY_MS, IMPORTANT_MARKER, MAX_ASKS, RELEASES_URL, UpdateChecker, compareVersions, getJson, newestRelease, releasePage, releasesUrl,
  type RequestLike, type UpdateDeps,
} from './update-check';
import { readTrustConfig } from './trust';

const rel = (tag: string, extra: Record<string, unknown> = {}) => ({ tag_name: tag, draft: false, prerelease: true, body: 'notes', ...extra });

describe('versions', () => {
  it('compares numbers, not text', () => {
    expect(compareVersions('0.9.10', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '0.99.99')).toBeGreaterThan(0);
    expect(compareVersions('v0.9.3', '0.9.3')).toBe(0);
    expect(compareVersions('0.9.3-rc1', '0.9.3')).toBeNull();
    expect(compareVersions('latest', '0.9.3')).toBeNull();
  });
  it('picks the highest newer release, ignores drafts, odd tags and what is not a list', () => {
    const list = [rel('v0.9.9'), rel('v0.9.10'), rel('v0.9.11', { draft: true }), rel('nightly'), rel('v0.9.4-evil/../x'), rel('v0.9.2'), null, 'x', { tag_name: 5 }];
    expect(newestRelease(list, '0.9.3')).toEqual({ version: '0.9.10', important: false });
    expect(newestRelease(list, '0.9.10')).toBeNull();
    expect(newestRelease({ tag_name: 'v9.9.9' }, '0.9.3')).toBeNull();
    expect(newestRelease('<html>', '0.9.3')).toBeNull();
  });
  it('the marker of any newer release makes the notice important; the notes are never returned', () => {
    const r = newestRelease([rel('v0.9.5'), rel('v0.9.4', { body: `Fixes a loss of records.\n${IMPORTANT_MARKER}` }), rel('v0.9.2', { body: IMPORTANT_MARKER })], '0.9.3')!;
    expect(r).toEqual({ version: '0.9.5', important: true });
    expect(JSON.stringify(r)).not.toContain('records');
    expect(newestRelease([rel('v0.9.2', { body: IMPORTANT_MARKER })], '0.9.3')).toBeNull();   // already installed or older: no notice
    expect(newestRelease([rel('v0.9.4', { body: '<!-- basecraft:important' })], '0.9.3')!.important).toBe(false);
  });
  it('the page is built from the repository and the version, nothing else', () => {
    expect(releasePage('0.9.4')).toBe('https://github.com/gdsolutions-dev/BaseCraft/releases/tag/v0.9.4');
  });
});

describe('the address', () => {
  it('a packaged application ignores the environment', () => {
    expect(releasesUrl({ BASECRAFT_UPDATE_URL: 'http://127.0.0.1:1/x' }, true)).toBe(RELEASES_URL);
    expect(RELEASES_URL).toMatch(/^https:\/\/api\.github\.com\/repos\/gdsolutions-dev\/BaseCraft\/releases/);
  });
  it('a development run may point at another server; a test run only at this computer, and never at GitHub by default', () => {
    expect(releasesUrl({ BASECRAFT_UPDATE_URL: 'http://example.com/x' }, false)).toBe('http://example.com/x');
    expect(releasesUrl({}, false)).toBe(RELEASES_URL);
    expect(releasesUrl({ BASECRAFT_E2E: '1' }, false)).toBeNull();
    expect(releasesUrl({ BASECRAFT_E2E: '1', BASECRAFT_UPDATE_URL: 'http://example.com/x' }, false)).toBeNull();
    expect(releasesUrl({ BASECRAFT_E2E: '1', BASECRAFT_UPDATE_URL: 'http://127.0.0.1:5/x' }, false)).toBe('http://127.0.0.1:5/x');
    expect(releasesUrl({ BASECRAFT_UPDATE_URL: 'not an address' }, false)).toBeNull();
  });
});

describe('the administrator', () => {
  it('"updateCheck": false in the system file turns it off, whatever else the file holds', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bc-trust-'));
    try {
      const f = join(dir, 'trust.json');
      writeFileSync(f, JSON.stringify({ trustedFolders: [{ path: '/a', subfolders: true }], updateCheck: false }));
      expect(readTrustConfig(f)).toMatchObject({ updateCheckOff: true, trustedFolders: [{ path: '/a', subfolders: true }] });
      writeFileSync(f, JSON.stringify({ updateCheck: false }));
      expect(readTrustConfig(f).updateCheckOff).toBe(true);
      writeFileSync(f, JSON.stringify({ trustedFolders: [], updateCheck: 'no' }));
      expect(readTrustConfig(f)).toEqual({ trustedFolders: [] });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

// ---- the request, against a stand-in for Electron's ClientRequest ---------------------------------------------------------------
class FakeReq extends EventEmitter implements RequestLike {
  headers: Record<string, string> = {}; aborted = false; followed = 0;
  setHeader(k: string, v: string) { this.headers[k] = v; }
  end() { /* the test drives the events */ }
  abort() { this.aborted = true; }
  followRedirect() { this.followed++; }
  respond(status: number, chunks: Buffer[], headers: Record<string, string> = {}) {
    const res = Object.assign(new EventEmitter(), { statusCode: status, headers });
    this.emit('response', res);
    for (const c of chunks) res.emit('data', c);
    res.emit('end');
  }
}
const run = (fn: (r: FakeReq) => void, limits?: Parameters<typeof getJson>[2]) => {
  const r = new FakeReq();
  const p = getJson(() => r, 'https://api.github.com/repos/x/y/releases', limits);
  fn(r);
  return { r, p };
};

describe('getJson', () => {
  it('reads a small JSON answer; asks with a generic User-Agent and no cookie header', async () => {
    const { r, p } = run((q) => q.respond(200, [Buffer.from('[{"a":'), Buffer.from('1}]')]));
    await expect(p).resolves.toEqual([{ a: 1 }]);
    expect(r.headers['User-Agent']).toBe('BaseCraft');
    expect(r.headers['Accept-Language']).toBe('en');   // never the user's language
    expect(Object.keys(r.headers).map((k) => k.toLowerCase())).not.toContain('cookie');
  });
  it('refuses a status other than 200, anything that is not JSON, an answer over 1 MB (declared or streamed)', async () => {
    await expect(run((q) => q.respond(403, [])).p).rejects.toThrow('status 403');
    await expect(run((q) => q.respond(200, [Buffer.from('<html>')])).p).rejects.toThrow('not json');
    await expect(run((q) => q.respond(200, [], { 'content-length': '1000001' })).p).rejects.toThrow('too large');
    const big = run((q) => q.respond(200, [Buffer.alloc(600_000, 32), Buffer.alloc(600_000, 32)]));
    await expect(big.p).rejects.toThrow('too large');
    expect(big.r.aborted).toBe(true);
  });
  it('gives up after the time limit and aborts', async () => {
    vi.useFakeTimers();
    try {
      const { r, p } = run(() => undefined);
      const caught = p.catch((e: Error) => e.message);
      await vi.advanceTimersByTimeAsync(10_001);
      await expect(caught).resolves.toBe('timeout');
      expect(r.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it('follows a redirect inside api.github.com only, three at most', async () => {
    const ok = run((q) => { q.emit('redirect', 301, 'GET', 'https://api.github.com/repositories/1/releases'); q.respond(200, [Buffer.from('[]')]); });
    await expect(ok.p).resolves.toEqual([]);
    expect(ok.r.followed).toBe(1);
    for (const to of ['https://evil.example/releases', 'http://api.github.com/x', 'https://api.github.com.evil.example/x', 'file:///etc/passwd', 'nonsense']) {
      const bad = run((q) => q.emit('redirect', 302, 'GET', to));
      await expect(bad.p).rejects.toThrow('redirect');
      expect(bad.r.followed).toBe(0);
    }
    const loop = run((q) => { for (let i = 0; i < 4; i++) q.emit('redirect', 302, 'GET', 'https://api.github.com/again'); });
    await expect(loop.p).rejects.toThrow('redirect');
    expect(loop.r.followed).toBe(3);
  });
  it('a network error rejects', async () => {
    await expect(run((q) => q.emit('error', new Error('ENOTFOUND'))).p).rejects.toThrow('ENOTFOUND');
  });
});

// ---- the choice and the rules of the question -----------------------------------------------------------------------------------
describe('UpdateChecker', () => {
  let dir: string, file: string, now: number, off: boolean, got: unknown, fetched: Mock<() => void>;
  const make = (over: Partial<UpdateDeps> = {}) => new UpdateChecker({
    file, current: '0.9.3', now: () => now, off: () => off, changed: () => undefined, fetchReleases: () => { fetched(); return Promise.resolve(got); }, ...over,
  });
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'bc-upd-')); file = join(dir, 'update-check.json'); now = Date.UTC(2026, 11, 8); off = false; got = [rel('v0.9.4')]; fetched = vi.fn<() => void>(); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('NO request of any kind before a yes: every way of getting here, then every call', async () => {
    const boom = () => { throw new Error('a request left the computer'); };
    // a stand-in network that fails the test on any call, whatever the state: fresh, shown, closed, refused, three times asked, admin off
    const states: ((u: UpdateChecker) => void)[] = [
      () => undefined,
      (u) => u.answer('shown'),
      (u) => { u.answer('shown'); u.answer('closed'); },
      (u) => u.answer('no'),
    ];
    for (const prepare of states) {
      rmSync(file, { force: true });
      const u = make({ fetchReleases: boom as never });
      prepare(u);
      u.state(); u.skip(); u.page();
      await u.maybeCheck();
      expect((await u.checkNow()).ok).toBe(false);
      const reopened = make({ fetchReleases: boom as never });   // the next start
      await reopened.maybeCheck();
      expect((await reopened.checkNow()).ok).toBe(false);
    }
    // three starts that ask without an answer
    rmSync(file, { force: true });
    for (let i = 0; i < MAX_ASKS + 2; i++) { const u = make({ fetchReleases: boom as never }); u.answer('shown'); await u.maybeCheck(); }
    // administrator's switch: even a stored yes asks nothing
    writeFileSync(file, JSON.stringify({ choice: 'yes', asked: 1, lastCheck: null, newer: null, skipped: null }));
    off = true;
    const adm = make({ fetchReleases: boom as never });
    await adm.maybeCheck();
    expect((await adm.checkNow()).ok).toBe(false);
    expect(adm.answer('yes').available).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('first start: the question is due; shown it counts once; asked again at later starts, three times at most, then it is a No', () => {
    for (let start = 1; start <= MAX_ASKS; start++) {
      const u = make();
      expect(u.state()).toMatchObject({ available: true, choice: 'unset', ask: true });
      u.answer('shown'); u.answer('shown');   // twice in a run: once counted
      u.answer('closed');
    }
    const later = make();
    expect(later.state()).toMatchObject({ choice: 'unset', ask: false, newer: null });
    expect(JSON.parse(readFileSync(file, 'utf8')).asked).toBe(MAX_ASKS);
  });
  it('a question not shown (a startup form on top) is not counted', () => {
    for (let i = 0; i < 6; i++) make().state();
    expect(make().state().ask).toBe(true);
  });
  it('the question stays due while it is on screen in the third run, and an answer ends it for good', () => {
    writeFileSync(file, JSON.stringify({ choice: 'unset', asked: 2 }));
    const u = make();
    u.answer('shown');
    expect(u.state().ask).toBe(true);
    expect(u.answer('yes')).toMatchObject({ choice: 'yes', ask: false });
    expect(make().state()).toMatchObject({ choice: 'yes', ask: false });
  });

  it('a yes: one request, then at most one a day; the date is kept; a newer version shows', async () => {
    const u = make();
    u.answer('yes');
    await u.maybeCheck();
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(u.state()).toMatchObject({ lastCheck: now, newer: { version: '0.9.4', important: false } });
    await u.maybeCheck();
    now += DAY_MS - 1; await u.maybeCheck();
    expect(fetched).toHaveBeenCalledTimes(1);
    now += 2; await u.maybeCheck();
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(make().state().newer).toEqual({ version: '0.9.4', important: false });   // kept for the next start, no request
    expect(fetched).toHaveBeenCalledTimes(2);
  });
  it('a clock set back does not stop the checks for a day', async () => {
    const u = make(); u.answer('yes'); await u.maybeCheck();
    now -= 5 * DAY_MS; await u.maybeCheck();
    expect(fetched).toHaveBeenCalledTimes(2);
  });
  it('any failure is silent in the daily check, and told by Check now; a bad answer changes nothing', async () => {
    const u = make({ fetchReleases: () => { fetched(); return Promise.reject(new Error('offline')); } });
    u.answer('yes');
    await expect(u.maybeCheck()).resolves.toBeUndefined();
    expect(u.state().lastCheck).toBeNull();
    expect((await u.checkNow()).ok).toBe(false);
    got = '<html>not a list</html>';
    const v = make(); await v.checkNow();
    expect(v.state().newer).toBeNull();
  });
  it('Check now works after a yes, even the same day', async () => {
    const u = make(); u.answer('yes'); await u.maybeCheck();
    got = [rel('v0.9.5')];
    expect(await u.checkNow()).toMatchObject({ ok: true, state: { newer: { version: '0.9.5' } } });
    expect(fetched).toHaveBeenCalledTimes(2);
  });
  it('Skip this version hides it until a higher one comes; an important one cannot be skipped', async () => {
    const u = make(); u.answer('yes'); await u.maybeCheck();
    expect(u.skip().newer).toBeNull();
    expect(make().state().newer).toBeNull();
    got = [rel('v0.9.5')]; now += 2 * DAY_MS;
    const w = make(); await w.maybeCheck();
    expect(w.state().newer?.version).toBe('0.9.5');

    got = [rel('v0.9.6', { body: IMPORTANT_MARKER })];
    const x = make(); await x.checkNow();
    expect(x.skip().newer).toEqual({ version: '0.9.6', important: true });
    expect(make().state().newer?.important).toBe(true);
  });
  it('a No forgets the notice; after an update the old notice is gone', async () => {
    const u = make(); u.answer('yes'); await u.maybeCheck();
    expect(make({ current: '0.9.4' }).state().newer).toBeNull();
    expect(make({ current: '0.9.3' }).state().newer).not.toBeNull();
    u.answer('no');
    expect(u.state()).toMatchObject({ choice: 'no', newer: null });
  });
  it('a damaged or hand-edited file is read as nothing answered', () => {
    writeFileSync(file, '{"choice":"maybe","asked":99,"lastCheck":"x","newer":{"version":"<script>"},"skipped":7}');
    expect(make().state()).toMatchObject({ choice: 'unset', lastCheck: null, newer: null, ask: false });   // asked is capped: three asks used
    writeFileSync(file, 'not json');
    expect(make().state().ask).toBe(true);
  });
  it('the page opened comes from the checked version, never from the answer', async () => {
    got = [rel('v0.9.4', { html_url: 'https://evil.example/', url: 'https://evil.example/' })];
    const u = make(); u.answer('yes'); await u.maybeCheck();
    expect(u.page()).toBe('https://github.com/gdsolutions-dev/BaseCraft/releases/tag/v0.9.4');
  });
  it('two checks at once make one request', async () => {
    let release!: (v: unknown) => void;
    const u = make({ fetchReleases: () => { fetched(); return new Promise((r) => { release = r; }); } });
    u.answer('yes');
    const a = u.maybeCheck(), b = u.checkNow();
    release([]);
    await Promise.all([a, b]);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
